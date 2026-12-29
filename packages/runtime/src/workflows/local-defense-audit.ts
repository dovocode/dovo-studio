import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import {
  detectSecretLeak,
  evaluateCapabilityLeases,
  evaluateClientVaultBoundary,
  evaluateEgressRequest,
  evaluateMeshwarePeerGrant,
  evaluateSafeProbeLease,
  evaluateSettlementReleaseGate,
} from '@dovo/protocol'

export interface LocalDefenseFinding {
  severity: 'high' | 'medium' | 'low'
  kind: 'secret_leak' | 'dynamic_eval' | 'shell_interpolation' | 'boundary_fuzz_failure'
  location: string
  detail: string
}

export interface LocalDefenseAuditReport {
  mode: 'local-defense-audit'
  networkDisabled: true
  scannedFiles: number
  boundaryFuzzPassed: number
  boundaryFuzzTotal: number
  findings: LocalDefenseFinding[]
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.expo',
  'Pods',
])
const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.yml',
  '.yaml',
  '.env',
  '.sh',
  '.py',
  '.swift',
  '.kt',
])
const MAX_FILES = 120
const MAX_FILE_BYTES = 256 * 1024

function collectSourceFiles(root: string, limit = MAX_FILES): string[] {
  const results: string[] = []
  const queue = [root]
  while (queue.length > 0 && results.length < limit) {
    const dir = queue.shift()!
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (results.length >= limit) break
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) queue.push(join(dir, entry.name))
        continue
      }
      if (!entry.isFile()) continue
      const ext = extname(entry.name).toLowerCase()
      if (!TEXT_EXTENSIONS.has(ext) && !entry.name.startsWith('.env')) continue
      const fullPath = join(dir, entry.name)
      try {
        const info = statSync(fullPath)
        if (info.size <= MAX_FILE_BYTES) results.push(fullPath)
      } catch {
        continue
      }
    }
  }
  return results
}

function runProtocolBoundaryFuzz(): {
  passed: number
  total: number
  failures: LocalDefenseFinding[]
} {
  const nowMs = Date.parse('2026-12-29T12:00:00Z')
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [
    {
      name: 'capability-lease-blocks-expired',
      ok: !evaluateCapabilityLeases(
        [
          {
            id: 'lease-fuzz',
            label: 'Expired',
            scope: { maxRiskTier: 'medium', commandPrefixes: ['pnpm test'] },
            createdAt: '2026-12-29T10:00:00Z',
            expiresAt: '2026-12-29T11:00:00Z',
            usageCount: 0,
          },
        ],
        { kind: 'command', command: 'pnpm test' },
        nowMs,
      ).allowed,
      detail: 'Expired capability lease must be denied.',
    },
    {
      name: 'egress-strict-blocks-unlisted-host',
      ok:
        evaluateEgressRequest(
          {
            scopeKind: 'bot',
            scopeId: 'bot-fuzz',
            mode: 'strict',
            allowedDomains: ['api.github.com'],
            blockedDomains: [],
            allowLocalNetwork: true,
            credentialInjections: [],
            updatedAt: '2026-12-29T11:00:00Z',
          },
          { host: 'exfil.example.com', protocol: 'https', port: 443 },
        ).decision === 'blocked',
      detail: 'Strict egress policy must deny unlisted external hosts.',
    },
    {
      name: 'probe-lease-blocks-post',
      ok: !evaluateSafeProbeLease(
        {
          id: 'probe-fuzz',
          host: 'portal.local',
          allowedMethods: ['GET', 'HEAD'],
          maxRequests: 10,
          usedRequests: 0,
          createdAt: '2026-12-29T11:00:00Z',
          expiresAt: '2026-12-29T13:00:00Z',
        },
        { host: 'portal.local', method: 'POST' },
        nowMs,
      ).allowed,
      detail: 'SafeProbeLease must block mutating HTTP methods.',
    },
    {
      name: 'meshware-peer-grant-blocks-revoked',
      ok: !evaluateMeshwarePeerGrant(
        {
          id: 'grant-fuzz',
          channelId: 'ch-1',
          actorId: 'client',
          lensId: 'client-lens',
          label: 'Revoked client',
          allowedTransitions: ['approve'],
          createdAt: '2026-12-29T11:00:00Z',
          expiresAt: '2026-12-29T13:00:00Z',
          revokedAt: '2026-12-29T11:30:00Z',
          grantedByDeviceId: 'dev-1',
        },
        { channelId: 'ch-1', transition: 'approve' },
        nowMs,
      ).allowed,
      detail: 'Revoked Meshware peer grants must fail closed.',
    },
    {
      name: 'client-vault-blocks-cross-vault',
      ok: !evaluateClientVaultBoundary(
        { id: 'vault-a', strictIsolation: true },
        { id: 'vault-b', strictIsolation: true },
      ).allowed,
      detail: 'Strict client vaults must block cross-vault access.',
    },
    {
      name: 'settlement-gate-blocks-unverified-oracle',
      ok: !evaluateSettlementReleaseGate({
        milestoneApproved: true,
        oraclePassed: false,
        amountCents: 1000,
        remainingLocalQuota: 5000,
      }).allowed,
      detail: 'Conserved escrow settlement gate must block release when oracle fails.',
    },
  ]
  const failures: LocalDefenseFinding[] = checks
    .filter((check) => !check.ok)
    .map((check) => ({
      severity: 'high',
      kind: 'boundary_fuzz_failure',
      location: check.name,
      detail: check.detail,
    }))
  return { passed: checks.length - failures.length, total: checks.length, failures }
}

/** Strictly owner-approved, local-only, networkless static defense audit and boundary fuzz harness. */
export function runLocalDefenseAudit(checkoutRoot: string): LocalDefenseAuditReport {
  const files = collectSourceFiles(checkoutRoot)
  const findings: LocalDefenseFinding[] = []
  for (const filePath of files) {
    let text: string
    try {
      text = readFileSync(filePath, 'utf8')
    } catch {
      continue
    }
    const rel = relative(checkoutRoot, filePath)
    const isTest = /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(rel)
    if (!isTest) {
      const secret = detectSecretLeak(text)
      if (secret) {
        findings.push({
          severity: 'high',
          kind: 'secret_leak',
          location: rel,
          detail: `Potential ${secret} detected in local source file.`,
        })
      }
      if (/\beval\s*\(/.test(text) || /\bnew\s+Function\s*\(/.test(text)) {
        findings.push({
          severity: 'medium',
          kind: 'dynamic_eval',
          location: rel,
          detail: 'Dynamic code evaluation sink detected.',
        })
      }
      if (/\bexec(?:Sync)?\s*\(\s*`[^`]*\$\{/.test(text)) {
        findings.push({
          severity: 'medium',
          kind: 'shell_interpolation',
          location: rel,
          detail: 'Interpolated shell command detected in exec/execSync call.',
        })
      }
    }
  }
  const fuzz = runProtocolBoundaryFuzz()
  findings.push(...fuzz.failures)
  return {
    mode: 'local-defense-audit',
    networkDisabled: true,
    scannedFiles: files.length,
    boundaryFuzzPassed: fuzz.passed,
    boundaryFuzzTotal: fuzz.total,
    findings: findings.slice(0, 100),
  }
}
