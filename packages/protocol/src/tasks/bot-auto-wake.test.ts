import { describe, expect, it } from 'vite-plus/test'
import {
  buildBotAutoWakePrompt,
  evaluateLookAroundCommand,
  inferBotAutoWakeChecks,
} from '../index.js'

describe('integration-aware Bot auto-wake and Look Around', () => {
  it('infers mail, server update, custom MCP, connector, and instruction checks beyond PRs', () => {
    const checks = inferBotAutoWakeChecks({
      botTitle: 'Ops & Inbox Bot',
      role: 'Personal Ops Assistant',
      responsibilities: 'Check if Ubuntu servers need apt updates and watch urgent client emails.',
      instructions: 'Use the homelab-ssh MCP and Gmail tools to inspect unread messages.',
      mcpServers: [
        { name: 'gmail-mcp', transport: 'http', target: 'https://mcp.gmail.local/v1' },
        { name: 'homelab-ssh', transport: 'stdio', target: 'ssh-mcp-server' },
        { name: 'home-assistant', transport: 'http', target: 'http://ha.local:8123/mcp' },
      ],
      skills: [{ name: 'patch-triage', description: 'Summarize OS security updates' }],
      connectors: [
        { kind: 'google-direct', label: 'Work Gmail', target: 'https://gmail.googleapis.com/...' },
      ],
      host: { pressure: 'elevated', reasons: ['Disk space is getting low (5.2 GB free).'] },
    })

    expect(checks.some((c) => c.category === 'mail' && c.source === 'mcp:gmail-mcp')).toBe(true)
    expect(
      checks.some((c) => c.category === 'server-updates' && c.source === 'mcp:homelab-ssh'),
    ).toBe(true)
    expect(checks.some((c) => c.category === 'mcp' && c.source === 'mcp:home-assistant')).toBe(true)
    expect(checks.some((c) => c.source === 'connector:google-direct')).toBe(true)
    expect(checks.some((c) => c.category === 'skill' && c.source === 'skill:patch-triage')).toBe(
      true,
    )

    const prompt = buildBotAutoWakePrompt(
      {
        botTitle: 'Ops & Inbox Bot',
        role: 'Personal Ops Assistant',
        responsibilities:
          'Check if Ubuntu servers need apt updates and watch urgent client emails.',
        mcpServers: [
          { name: 'gmail-mcp', transport: 'http', target: 'https://mcp.gmail.local/v1' },
          { name: 'homelab-ssh', transport: 'stdio', target: 'ssh-mcp-server' },
        ],
        skills: [{ name: 'patch-triage' }],
        connectors: [{ kind: 'google-direct', label: 'Work Gmail' }],
        host: { pressure: 'elevated', reasons: ['Disk space is getting low (5.2 GB free).'] },
      },
      { mode: 'look-around' },
    )
    expect(prompt).toContain('Connected MCP servers: gmail-mcp (http), homelab-ssh (stdio)')
    expect(prompt).toContain('Connected local integrations: Work Gmail [google-direct]')
    expect(prompt).toContain('Enabled skills: patch-triage')
    expect(prompt).toContain('Disk space is getting low')
    expect(prompt).toContain('Check recent mail (gmail-mcp)')
    expect(prompt).toContain('Check server updates & health (homelab-ssh)')
  })

  it('infers checks purely from instructions when no MCP servers are configured yet', () => {
    const checks = inferBotAutoWakeChecks({
      botTitle: 'Mail & Server Helper',
      responsibilities: 'Read my last emails and check if the Linux server needs updates.',
      mcpServers: [],
      skills: [],
      connectors: [],
    })
    expect(checks.map((c) => c.category)).toContain('mail')
    expect(checks.map((c) => c.category)).toContain('server-updates')
  })

  it('allows read-only server update and system health checks in Look Around while blocking mutations', () => {
    // Allowed read-only server & update checks
    expect(evaluateLookAroundCommand('apt list --upgradable').allowed).toBe(true)
    expect(evaluateLookAroundCommand('apt-get -s upgrade').allowed).toBe(true)
    expect(evaluateLookAroundCommand('brew outdated').allowed).toBe(true)
    expect(evaluateLookAroundCommand('dnf check-update').allowed).toBe(true)
    expect(evaluateLookAroundCommand('pacman -Qu').allowed).toBe(true)
    expect(evaluateLookAroundCommand('apk list -u').allowed).toBe(true)
    expect(evaluateLookAroundCommand('zypper list-updates').allowed).toBe(true)
    expect(evaluateLookAroundCommand('pnpm outdated').allowed).toBe(true)
    expect(evaluateLookAroundCommand('systemctl status nginx').allowed).toBe(true)
    expect(evaluateLookAroundCommand('systemctl list-units --failed').allowed).toBe(true)
    expect(evaluateLookAroundCommand('docker ps').allowed).toBe(true)
    expect(evaluateLookAroundCommand('kubectl get pods').allowed).toBe(true)
    expect(evaluateLookAroundCommand('uptime').allowed).toBe(true)
    expect(evaluateLookAroundCommand('df -h').allowed).toBe(true)
    expect(evaluateLookAroundCommand('free -m').allowed).toBe(true)
    expect(evaluateLookAroundCommand('journalctl -n 50 --no-pager').allowed).toBe(true)

    // Strictly blocked mutating commands and shell escapes
    expect(evaluateLookAroundCommand('apt upgrade -y').allowed).toBe(false)
    expect(evaluateLookAroundCommand('apt install curl').allowed).toBe(false)
    expect(evaluateLookAroundCommand('apt-get upgrade').allowed).toBe(false)
    expect(evaluateLookAroundCommand('brew upgrade').allowed).toBe(false)
    expect(evaluateLookAroundCommand('systemctl restart nginx').allowed).toBe(false)
    expect(evaluateLookAroundCommand('docker rm -f web').allowed).toBe(false)
    expect(evaluateLookAroundCommand('kubectl delete pod web').allowed).toBe(false)
    expect(evaluateLookAroundCommand('journalctl --vacuum-time=1d').allowed).toBe(false)
    expect(evaluateLookAroundCommand('apt list --upgradable && reboot').allowed).toBe(false)
  })
})
