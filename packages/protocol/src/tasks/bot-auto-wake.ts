import type { LocalConnectorKind } from './bot-external-trust.js'

export type BotAutoWakeCategory =
  | 'mail'
  | 'calendar'
  | 'messaging'
  | 'server-updates'
  | 'mcp'
  | 'issues'
  | 'code-prs'
  | 'skill'
  | 'custom'

export interface BotWakeMcpSummary {
  name: string
  transport: 'http' | 'stdio' | 'gateway'
  target?: string
}

export interface BotWakeSkillSummary {
  name: string
  description?: string
}

export interface BotWakeConnectorSummary {
  kind: LocalConnectorKind
  label: string
  target?: string
}

export interface BotWakeHostSummary {
  pressure?: 'normal' | 'elevated' | 'critical'
  reasons?: readonly string[]
  runtimeUpdateAvailable?: boolean
  currentVersion?: string
  latestVersion?: string
}

export interface BotAutoWakeContext {
  botTitle: string
  role?: string
  responsibilities?: string
  instructions?: string
  focus?: string
  mcpServers: readonly BotWakeMcpSummary[]
  skills: readonly BotWakeSkillSummary[]
  connectors: readonly BotWakeConnectorSummary[]
  proactiveRules?: readonly string[]
  host?: BotWakeHostSummary
}

export interface BotAutoWakeCheck {
  id: string
  category: BotAutoWakeCategory
  label: string
  source: string
  promptHint: string
  suggestedSchedule: string
}

const MAIL_RE =
  /\b(gmail|mails?|emails?|inbox|imap|smtp|outlook|fastmail|postmark|resend|protonmail)\b/i
const CALENDAR_RE = /\b(calendars?|gcal|caldav|meetings?|schedule|appointments?|events?)\b/i
const MESSAGING_RE =
  /\b(slack|discord|teams|whatsapp|signal|telegram|mattermost|chat|mentions?|dms?)\b/i
const SERVER_UPDATE_RE =
  /\b(servers?|updates?|upgrades?|patch(?:es)?|apt|brew|dnf|yum|pacman|apk|zypper|systemd|systemctl|docker|kubernetes|k8s|ssh|proxmox|vps|hosts?|disk|memory|uptime|reboot|linux|debian|ubuntu|homelab|tailscale|netbird|outdated)\b/i
const ISSUES_RE =
  /\b(linear|jira|notion|asana|trello|sentry|pagerduty|datadog|issues?|tickets?|incidents?|alerts?)\b/i
const CODE_PR_RE =
  /\b(github|gitlab|forgejo|bitbucket|pull requests?|\bprs?\b|ci\b|pipelines?|builds?|repositor(?:y|ies)|git)\b/i

function classifyMcpServer(server: BotWakeMcpSummary): {
  category: BotAutoWakeCategory
  label: string
  promptHint: string
  suggestedSchedule: string
} {
  const probe = `${server.name} ${server.target ?? ''}`
  if (MAIL_RE.test(probe)) {
    return {
      category: 'mail',
      label: `Check recent mail (${server.name})`,
      promptHint: `Use MCP server "${server.name}" to read recent or unread emails and surface urgent messages or items needing a reply.`,
      suggestedSchedule: '*/30 * * * *',
    }
  }
  if (CALENDAR_RE.test(probe)) {
    return {
      category: 'calendar',
      label: `Check upcoming calendar (${server.name})`,
      promptHint: `Use MCP server "${server.name}" to check upcoming meetings, schedule changes, or prep needed soon.`,
      suggestedSchedule: '0 8 * * 1-5',
    }
  }
  if (MESSAGING_RE.test(probe)) {
    return {
      category: 'messaging',
      label: `Check messages (${server.name})`,
      promptHint: `Use MCP server "${server.name}" to check recent mentions, unread threads, or unanswered requests.`,
      suggestedSchedule: '*/30 * * * *',
    }
  }
  if (SERVER_UPDATE_RE.test(probe)) {
    return {
      category: 'server-updates',
      label: `Check server updates & health (${server.name})`,
      promptHint: `Use MCP server "${server.name}" to check whether servers need OS/package updates, have failed services, or show disk/memory pressure.`,
      suggestedSchedule: '0 9 * * *',
    }
  }
  if (ISSUES_RE.test(probe)) {
    return {
      category: 'issues',
      label: `Check issues & alerts (${server.name})`,
      promptHint: `Use MCP server "${server.name}" to review newly assigned issues, alerts, or blockers.`,
      suggestedSchedule: '0 * * * *',
    }
  }
  if (CODE_PR_RE.test(probe)) {
    return {
      category: 'code-prs',
      label: `Check PRs & CI (${server.name})`,
      promptHint: `Use MCP server "${server.name}" to check open pull requests, review requests, and failing CI pipelines.`,
      suggestedSchedule: '0 * * * 1-5',
    }
  }
  return {
    category: 'mcp',
    label: `Check ${server.name}`,
    promptHint: `Use connected MCP server "${server.name}" (read-only) to inspect recent activity and report anything that needs attention.`,
    suggestedSchedule: '0 * * * *',
  }
}

function classifyConnector(connector: BotWakeConnectorSummary): BotAutoWakeCheck {
  switch (connector.kind) {
    case 'google-direct':
      return {
        id: `connector:${connector.kind}:${connector.label}`,
        category: CALENDAR_RE.test(`${connector.label} ${connector.target ?? ''}`)
          ? 'calendar'
          : 'mail',
        label: `Check ${connector.label || 'Gmail / Google'}`,
        source: `connector:${connector.kind}`,
        promptHint: `Inspect recent items from ${connector.label} (${connector.target || 'Google Direct'}) and summarize anything urgent or awaiting a reply.`,
        suggestedSchedule: '*/30 * * * *',
      }
    case 'slack-socket':
    case 'whatsapp-local':
    case 'signal-local':
      return {
        id: `connector:${connector.kind}:${connector.label}`,
        category: 'messaging',
        label: `Check ${connector.label}`,
        source: `connector:${connector.kind}`,
        promptHint: `Review recent inbound messages from ${connector.label} (${connector.kind}) and surface unanswered questions.`,
        suggestedSchedule: '*/30 * * * *',
      }
    case 'linear-poll':
      return {
        id: `connector:${connector.kind}:${connector.label}`,
        category: 'issues',
        label: `Check Linear (${connector.label})`,
        source: `connector:${connector.kind}`,
        promptHint: `Review recent Linear issue updates from ${connector.label} and highlight blockers or assignments.`,
        suggestedSchedule: '0 * * * 1-5',
      }
    case 'github-poll':
      return {
        id: `connector:${connector.kind}:${connector.label}`,
        category: 'code-prs',
        label: `Check GitHub (${connector.label})`,
        source: `connector:${connector.kind}`,
        promptHint: `Review recent GitHub PRs, issues, and CI runs for ${connector.target || connector.label}.`,
        suggestedSchedule: '0 * * * 1-5',
      }
    default:
      return {
        id: `connector:${connector.kind}:${connector.label}`,
        category: 'custom',
        label: `Check ${connector.label}`,
        source: `connector:${connector.kind}`,
        promptHint: `Inspect recent events received through ${connector.label} (${connector.kind}) and surface anything actionable.`,
        suggestedSchedule: '0 * * * *',
      }
  }
}

/** Derive integration-aware auto-wake checks from a Bot's connected MCP servers, local connectors,
 * enabled skills, host status, and written instructions/responsibilities. */
export function inferBotAutoWakeChecks(context: BotAutoWakeContext): BotAutoWakeCheck[] {
  const checks: BotAutoWakeCheck[] = []
  const seenIds = new Set<string>()
  const seenCategories = new Set<BotAutoWakeCategory>()

  const push = (check: BotAutoWakeCheck) => {
    if (seenIds.has(check.id)) return
    seenIds.add(check.id)
    seenCategories.add(check.category)
    checks.push(check)
  }

  // 1. Every connected MCP server on this Bot gets an explicit check.
  for (const server of context.mcpServers) {
    const classified = classifyMcpServer(server)
    push({
      id: `mcp:${server.name.toLowerCase()}`,
      category: classified.category,
      label: classified.label,
      source: `mcp:${server.name}`,
      promptHint: classified.promptHint,
      suggestedSchedule: classified.suggestedSchedule,
    })
  }

  // 2. Every enabled local connector on this Bot gets an explicit check.
  for (const connector of context.connectors) {
    push(classifyConnector(connector))
  }

  // 3. Infer additional tool/integration checks from the Bot's role, responsibilities, instructions, focus, and skills.
  const instructionText = [
    context.role ?? '',
    context.responsibilities ?? '',
    context.instructions ?? '',
    context.focus ?? '',
    ...context.skills.map((s) => `${s.name} ${s.description ?? ''}`),
  ]
    .join('\n')
    .trim()

  if (instructionText) {
    if (MAIL_RE.test(instructionText) && !seenCategories.has('mail')) {
      push({
        id: 'instruction:mail',
        category: 'mail',
        label: 'Check recent emails',
        source: 'instructions',
        promptHint:
          'Read the latest/unread emails using your configured mail tools or connectors and summarize urgent messages or follow-ups.',
        suggestedSchedule: '*/30 * * * *',
      })
    }
    if (CALENDAR_RE.test(instructionText) && !seenCategories.has('calendar')) {
      push({
        id: 'instruction:calendar',
        category: 'calendar',
        label: 'Check upcoming calendar',
        source: 'instructions',
        promptHint:
          'Check upcoming calendar events using your configured calendar tools and flag conflicts or meeting prep.',
        suggestedSchedule: '0 8 * * 1-5',
      })
    }
    if (SERVER_UPDATE_RE.test(instructionText) && !seenCategories.has('server-updates')) {
      push({
        id: 'instruction:server-updates',
        category: 'server-updates',
        label: 'Check server updates & health',
        source: 'instructions',
        promptHint:
          'Check whether host or remote servers have pending OS/package/runtime updates, failed services, or disk/memory pressure (read-only).',
        suggestedSchedule: '0 9 * * *',
      })
    }
    if (MESSAGING_RE.test(instructionText) && !seenCategories.has('messaging')) {
      push({
        id: 'instruction:messaging',
        category: 'messaging',
        label: 'Check unread messages',
        source: 'instructions',
        promptHint:
          'Check connected messaging tools for unread mentions or questions that need attention.',
        suggestedSchedule: '*/30 * * * *',
      })
    }
    if (ISSUES_RE.test(instructionText) && !seenCategories.has('issues')) {
      push({
        id: 'instruction:issues',
        category: 'issues',
        label: 'Check issues & alerts',
        source: 'instructions',
        promptHint:
          'Review connected issue trackers or alert sources for new incidents, assigned tickets, or blockers.',
        suggestedSchedule: '0 * * * 1-5',
      })
    }
    if (CODE_PR_RE.test(instructionText) && !seenCategories.has('code-prs')) {
      push({
        id: 'instruction:code-prs',
        category: 'code-prs',
        label: 'Check open PRs & CI',
        source: 'instructions',
        promptHint:
          'Review open pull requests, review requests, and failing CI checks across relevant repositories.',
        suggestedSchedule: '0 * * * 1-5',
      })
    }
  }

  // 4. Host runtime update or elevated load signal.
  if (
    (context.host?.runtimeUpdateAvailable ||
      (context.host?.pressure && context.host.pressure !== 'normal')) &&
    !seenCategories.has('server-updates')
  ) {
    push({
      id: 'host:status',
      category: 'server-updates',
      label: 'Check host health & updates',
      source: 'host',
      promptHint:
        'Review this computer’s resource pressure and available server/runtime updates and report if maintenance is needed.',
      suggestedSchedule: '0 9 * * *',
    })
  }

  // 5. Explicitly list enabled Bot skills when no integration check was found or as extra tool guidance.
  for (const skill of context.skills.slice(0, 5)) {
    push({
      id: `skill:${skill.name.toLowerCase()}`,
      category: 'skill',
      label: `Use skill: ${skill.name}`,
      source: `skill:${skill.name}`,
      promptHint: `Apply enabled skill "${skill.name}"${skill.description ? ` (${skill.description})` : ''} if relevant during this check.`,
      suggestedSchedule: '0 9 * * 1-5',
    })
  }

  // 6. Broad fallback only if the Bot has zero MCPs, connectors, skills, or recognizable instructions.
  if (!checks.length) {
    push({
      id: 'fallback:general',
      category: 'custom',
      label: 'Check ongoing responsibilities',
      source: 'default',
      promptHint:
        'Review your responsibilities, connected tools, open work items, mail/messages, server health, or pull requests as appropriate, and surface anything needing attention.',
      suggestedSchedule: '0 9 * * 1-5',
    })
  }

  return checks
}

/** Build a rich, integration-aware prompt for Look Around passes and Bot wake-ups. */
export function buildBotAutoWakePrompt(
  context: BotAutoWakeContext,
  options: {
    mode: 'look-around' | 'wakeup'
    label?: string
    explicitPrompt?: string
  },
): string {
  const checks = inferBotAutoWakeChecks(context)
  const sections: string[] = []

  if (options.mode === 'look-around') {
    sections.push(`[READ-ONLY LOOK AROUND for Bot "${context.botTitle}"]`)
  } else {
    sections.push(`[Scheduled wake-up: ${options.label?.trim() || 'Auto wake'}]`)
  }

  if (options.explicitPrompt?.trim()) {
    sections.push(options.explicitPrompt.trim())
  } else if (context.focus?.trim()) {
    sections.push(`Focus area: ${context.focus.trim()}`)
  }

  if (context.role?.trim() || context.responsibilities?.trim()) {
    const roleLines = [
      context.role?.trim() ? `Role: ${context.role.trim()}` : '',
      context.responsibilities?.trim()
        ? `Responsibilities: ${context.responsibilities.trim()}`
        : '',
    ].filter(Boolean)
    sections.push(roleLines.join('\n'))
  }

  // Connected integrations inventory so the agent actually uses its MCPs, connectors, and skills.
  const integrationLines: string[] = []
  if (context.mcpServers.length) {
    integrationLines.push(
      `Connected MCP servers: ${context.mcpServers.map((s) => `${s.name} (${s.transport})`).join(', ')}`,
    )
  }
  if (context.connectors.length) {
    integrationLines.push(
      `Connected local integrations: ${context.connectors.map((c) => `${c.label} [${c.kind}]`).join(', ')}`,
    )
  }
  if (context.skills.length) {
    integrationLines.push(`Enabled skills: ${context.skills.map((s) => s.name).join(', ')}`)
  }
  if (context.host) {
    const hostBits: string[] = []
    if (context.host.pressure) hostBits.push(`load=${context.host.pressure}`)
    if (context.host.runtimeUpdateAvailable) {
      hostBits.push(
        `runtime update available${context.host.latestVersion ? ` (${context.host.latestVersion})` : ''}`,
      )
    }
    if (context.host.reasons?.length) hostBits.push(context.host.reasons.join('; '))
    if (hostBits.length) integrationLines.push(`Host status: ${hostBits.join(' · ')}`)
  }
  if (integrationLines.length) {
    sections.push(
      `Connected tools & integrations:\n${integrationLines.map((l) => `- ${l}`).join('\n')}`,
    )
  }

  const hasExplicitPrompt = Boolean(options.explicitPrompt?.trim())
  if (options.mode === 'look-around' || !hasExplicitPrompt) {
    const checkLines = checks.map((c) => `- [${c.label}] ${c.promptHint}`)
    sections.push(`What to inspect during this wake-up:\n${checkLines.join('\n')}`)
  }

  if (context.proactiveRules?.length) {
    sections.push(
      `Learned owner preferences (follow strictly):\n${context.proactiveRules.map((r) => `- ${r}`).join('\n')}`,
    )
  }

  if (options.mode === 'look-around') {
    sections.push(
      'Inspect all relevant integrations strictly read-only. Never modify files, send external messages, install upgrades, or merge PRs.',
      'When you find an actionable item (urgent email, needed server update, failed check, issue, or follow-up), call `bot_suggest` with a concise title, why, optional link, and proposedAction (`bot_item`, `thread_prepare`, or `response_prepare`).',
      'If nothing needs attention across your connected tools, reply briefly that everything looks healthy.',
    )
  } else {
    sections.push(
      'Focus directly on this wake-up request. If nothing needs attention, reply in one short sentence so the thread stays low-noise.',
    )
  }

  return sections.join('\n\n')
}
