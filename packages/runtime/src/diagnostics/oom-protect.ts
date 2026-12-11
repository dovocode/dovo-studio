import { readFileSync, writeFileSync } from 'node:fs'

export interface OomProtectionStatus {
  platform: NodeJS.Platform
  supported: boolean
  applied: boolean
  currentScoreAdj?: number
  targetScoreAdj: number
  note: string
  systemdSnippet?: string
}

const DEFAULT_OOM_SCORE_ADJ = -500

export function readLinuxOomScoreAdj(): number | undefined {
  if (process.platform !== 'linux') return undefined
  try {
    const raw = readFileSync('/proc/self/oom_score_adj', 'utf8').trim()
    const parsed = Number.parseInt(raw, 10)
    return Number.isFinite(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** On Linux, attempt to lower `/proc/self/oom_score_adj` so the kernel OOM killer targets
 * runaway child builds/tests instead of killing the Dovo runtime process.
 * Falls back gracefully without throwing when unprivileged (standard non-root desktop user). */
export function applyRuntimeOomProtection(
  targetScoreAdj = DEFAULT_OOM_SCORE_ADJ,
): OomProtectionStatus {
  const clamped = Math.max(-1000, Math.min(1000, Math.round(targetScoreAdj)))
  const systemdSnippet = `[Service]\nOOMScoreAdjust=${clamped}`
  if (process.platform !== 'linux') {
    return {
      platform: process.platform,
      supported: false,
      applied: false,
      targetScoreAdj: clamped,
      note: 'Kernel /proc/self/oom_score_adj protection applies to Linux hosts only.',
    }
  }
  const before = readLinuxOomScoreAdj()
  if (before !== undefined && before <= clamped) {
    return {
      platform: 'linux',
      supported: true,
      applied: true,
      currentScoreAdj: before,
      targetScoreAdj: clamped,
      note: `Runtime already protected (oom_score_adj=${before}).`,
      systemdSnippet,
    }
  }
  try {
    writeFileSync('/proc/self/oom_score_adj', `${clamped}\n`, 'utf8')
    const after = readLinuxOomScoreAdj()
    return {
      platform: 'linux',
      supported: true,
      applied: true,
      currentScoreAdj: after ?? clamped,
      targetScoreAdj: clamped,
      note: `Applied oom_score_adj=${after ?? clamped} to runtime process.`,
      systemdSnippet,
    }
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'ERR'
    return {
      platform: 'linux',
      supported: true,
      applied: false,
      currentScoreAdj: before,
      targetScoreAdj: clamped,
      note: `Negative oom_score_adj requires CAP_SYS_RESOURCE or systemd OOMScoreAdjust=${clamped} (${code}).`,
      systemdSnippet,
    }
  }
}
