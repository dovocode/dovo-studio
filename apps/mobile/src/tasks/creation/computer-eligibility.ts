import { runtimeComputerName, type RuntimeOverview, type Repository } from '@dovo/protocol'
export type ComputerBlockerKind =
  | 'offline'
  | 'pairing-revoked'
  | 'project-removed'
  | 'provider-unavailable'

export type ComputerRecoveryAction =
  | { readonly kind: 'reconnect'; readonly label: string }
  | { readonly kind: 're-pair'; readonly label: string }
  | { readonly kind: 'add-project'; readonly label: string }
  | { readonly kind: 'choose-provider'; readonly label: string }

export type ComputerStartDiagnosis =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly kind: ComputerBlockerKind
      readonly computerName: string
      readonly message: string
      readonly recovery: ComputerRecoveryAction
      readonly keepDraft: true
    }

export type ComputerCandidate = {
  readonly runtimeId: string
  readonly name: string
  readonly connected: boolean
  readonly pairingRevoked?: boolean
  readonly error?: string
  readonly platform?: 'macos' | 'linux' | 'windows' | 'unknown'
  readonly hasProject: boolean
  readonly projectName?: string
  readonly projectError?: string
  readonly hasWriteAccess?: boolean
  readonly availableProviders?: readonly string[]
  readonly availableTools: readonly string[]
  readonly activeTaskCount: number
  readonly activityUpdatedAtMs?: number
}

export type ComputerSelectionRequirements = {
  readonly projectName?: string
  readonly requireProject?: boolean
  readonly requireWriteAccess?: boolean
  readonly requiredProvider?: string
  readonly requiredTools?: readonly string[]
  readonly nowMs?: number
  readonly staleActivityMs?: number
}

export type ComputerRecommendation = {
  readonly recommended: ComputerCandidate | null
  readonly reason: string
  readonly excluded: readonly {
    readonly runtimeId: string
    readonly name: string
    readonly reason: string
  }[]
}

export function computerCandidate(
  source: RuntimeOverview,
  project?: Repository,
  availableProviders?: readonly string[],
): ComputerCandidate {
  const snapshot = source.snapshot
  const environment = snapshot?.buildEnvironment
  const lastSeen = Date.parse(source.lastSeen ?? '')
  return {
    runtimeId: source.profile.id,
    name: runtimeComputerName(source),
    connected: source.connected,
    error: source.error ?? undefined,
    pairingRevoked: source.unauthorized,
    platform: environment?.platform,
    hasProject: !!project,
    projectName: project?.name,
    projectError: project?.gitIdentityError,
    hasWriteAccess: snapshot?.managedPolicy?.maxPermission !== 'read-only',
    availableProviders,
    availableTools: environment?.xcodebuild ? ['xcodebuild'] : [],
    activeTaskCount: (snapshot?.workspace.tasks ?? []).filter((task) => task.status === 'running')
      .length,
    activityUpdatedAtMs: Number.isFinite(lastSeen) ? lastSeen : undefined,
  }
}

/** The repository a computer would run. Before a project loads, a computer offers its scratch space. */
export function computerRepository(
  repositories: readonly Repository[],
  selected: Repository | undefined,
  active: boolean,
) {
  return repositories.find((repository) => {
    if (!selected || selected.kind === 'scratch') return repository.kind === 'scratch'
    return selected.gitIdentity
      ? repository.gitIdentity === selected.gitIdentity
      : active && repository.id === selected.id
  })
}

/** Prompt text affects suggestions only. Manual choices and offline drafts remain available. */
export function suggestedBuildTools(text: string) {
  return /\bxcodebuild\b/i.test(text) ||
    (/\b(?:iOS|iPhone|iPad|Xcode)\b/i.test(text) &&
      /\b(?:build|compile|install|deploy|run|simulator|archive)\b/i.test(text))
    ? ['ios', 'xcodebuild']
    : []
}

function findMissingTool(candidate: ComputerCandidate, required: readonly string[]) {
  const tools = new Set(candidate.availableTools.map((tool) => tool.toLowerCase()))
  if (candidate.platform === 'macos') {
    tools.add('macos')
    tools.add('ios')
    if (tools.has('xcodebuild')) tools.add('xcode')
  }
  return required.find((tool) => !tools.has(tool.toLowerCase()))
}

const PAIRING_REVOKED_RE = /revoked|unauthorized|invalid token|unpaired|pair again|\b401\b/i

export function isPairingRevokedError(error?: string): boolean {
  return Boolean(error && PAIRING_REVOKED_RE.test(error))
}

/**
 * Diagnoses why a project cannot start on a chosen computer (#70).
 * Always names the computer, separates offline / pairing revoked / project removed / provider unavailable,
 * provides a matching recovery action, and keeps the draft intact without rerouting it elsewhere.
 */
export function diagnoseComputerStartBlocker(
  candidate: Pick<
    ComputerCandidate,
    | 'name'
    | 'connected'
    | 'pairingRevoked'
    | 'error'
    | 'hasProject'
    | 'projectName'
    | 'projectError'
    | 'availableProviders'
  >,
  requirements: {
    readonly projectName?: string
    readonly requireProject?: boolean
    readonly requiredProvider?: string
  } = {},
): ComputerStartDiagnosis {
  const computerName = candidate.name.trim() || 'Selected computer'
  const projectName = requirements.projectName || candidate.projectName || 'This project'

  if (candidate.pairingRevoked || isPairingRevokedError(candidate.error)) {
    return {
      ok: false,
      kind: 'pairing-revoked',
      computerName,
      message: `Pairing for ${computerName} was revoked. Pair ${computerName} again to start here; your draft stays on this phone.`,
      recovery: { kind: 're-pair', label: `Pair ${computerName} again` },
      keepDraft: true,
    }
  }

  if (!candidate.connected) {
    return {
      ok: false,
      kind: 'offline',
      computerName,
      message: `${computerName} is offline. Reconnect ${computerName} or choose another computer. Your draft stays here.`,
      recovery: { kind: 'reconnect', label: `Reconnect ${computerName}` },
      keepDraft: true,
    }
  }

  if (requirements.requireProject && (!candidate.hasProject || Boolean(candidate.projectError))) {
    return {
      ok: false,
      kind: 'project-removed',
      computerName,
      message: candidate.projectError
        ? `${projectName} cannot start on ${computerName}: ${candidate.projectError}. Your draft stays here.`
        : `${projectName} was removed or is not available on ${computerName}. Add the project on ${computerName} or pick another computer; your draft stays here.`,
      recovery: { kind: 'add-project', label: `Add project on ${computerName}` },
      keepDraft: true,
    }
  }

  if (
    requirements.requiredProvider &&
    candidate.availableProviders !== undefined &&
    !candidate.availableProviders.some(
      (provider) => provider.toLowerCase() === requirements.requiredProvider!.toLowerCase(),
    )
  ) {
    return {
      ok: false,
      kind: 'provider-unavailable',
      computerName,
      message: `${requirements.requiredProvider} is unavailable on ${computerName}. Configure it or choose another provider; your draft stays here.`,
      recovery: { kind: 'choose-provider', label: 'Choose provider' },
      keepDraft: true,
    }
  }

  return { ok: true }
}

/**
 * Recommends an eligible computer from the phone (#30).
 * Filters by connectivity, project, access, provider, and required tools BEFORE comparing fresh activity.
 */
export function recommendEligibleComputer(
  candidates: readonly ComputerCandidate[],
  requirements: ComputerSelectionRequirements = {},
): ComputerRecommendation {
  const nowMs = requirements.nowMs ?? Date.now()
  const staleMs = requirements.staleActivityMs ?? 120_000
  const requiredTools = (requirements.requiredTools ?? []).map((t) => t.toLowerCase())
  const eligible: ComputerCandidate[] = []
  const excluded: Array<{ runtimeId: string; name: string; reason: string }> = []

  for (const candidate of candidates) {
    const startCheck = diagnoseComputerStartBlocker(candidate, {
      projectName: requirements.projectName,
      requireProject: requirements.requireProject,
      requiredProvider: requirements.requiredProvider,
    })
    if (!startCheck.ok) {
      excluded.push({
        runtimeId: candidate.runtimeId,
        name: candidate.name,
        reason: startCheck.kind,
      })
      continue
    }

    if (requirements.requireWriteAccess && candidate.hasWriteAccess === false) {
      excluded.push({
        runtimeId: candidate.runtimeId,
        name: candidate.name,
        reason: 'access-denied',
      })
      continue
    }

    if (requiredTools.length > 0) {
      const missingTool = findMissingTool(candidate, requiredTools)
      if (missingTool) {
        excluded.push({
          runtimeId: candidate.runtimeId,
          name: candidate.name,
          reason: `missing-tool:${missingTool}`,
        })
        continue
      }
    }

    eligible.push(candidate)
  }

  if (eligible.length === 0) {
    return {
      recommended: null,
      reason:
        'No online computer currently meets the project, access, provider, and tool requirements.',
      excluded,
    }
  }

  const isFresh = (candidate: ComputerCandidate) =>
    candidate.activityUpdatedAtMs === undefined || nowMs - candidate.activityUpdatedAtMs <= staleMs

  const ranked = [...eligible].sort((left, right) => {
    const leftFresh = isFresh(left) ? 0 : 1
    const rightFresh = isFresh(right) ? 0 : 1
    if (leftFresh !== rightFresh) return leftFresh - rightFresh
    if (left.activeTaskCount !== right.activeTaskCount) {
      return left.activeTaskCount - right.activeTaskCount
    }
    return left.name.localeCompare(right.name)
  })

  const chosen = ranked[0]!
  const matchedTraits = [
    requirements.requireProject ? 'project ready' : null,
    requirements.requiredProvider && chosen.availableProviders !== undefined
      ? requirements.requiredProvider
      : null,
    requiredTools.length ? requiredTools.join(', ') : null,
  ].filter(Boolean)
  const loadLabel =
    chosen.activeTaskCount === 0
      ? 'idle'
      : chosen.activeTaskCount === 1
        ? '1 active task'
        : `${chosen.activeTaskCount} active tasks`

  return {
    recommended: chosen,
    reason: matchedTraits.length
      ? `Recommended ${chosen.name} (${matchedTraits.join(' · ')} · ${loadLabel}).`
      : `Recommended ${chosen.name} (${loadLabel}).`,
    excluded,
  }
}

export type SendRecheckResult =
  | { readonly ok: true; readonly candidate: ComputerCandidate }
  | {
      readonly ok: false
      readonly keepDraft: true
      readonly askAgain: true
      readonly diagnosis:
        | Exclude<ComputerStartDiagnosis, { readonly ok: true }>
        | {
            readonly ok: false
            readonly kind: 'access-denied' | 'missing-tool'
            readonly computerName: string
            readonly message: string
            readonly keepDraft: true
          }
    }

/**
 * Rechecks the selected computer immediately before sending (#30/#70).
 * If the host disconnected or lost eligibility, keeps the draft and asks again rather than rerouting.
 */
export function recheckSelectedComputerBeforeSend(
  selectedRuntimeId: string,
  liveCandidates: readonly ComputerCandidate[],
  requirements: ComputerSelectionRequirements = {},
): SendRecheckResult {
  const live = liveCandidates.find((item) => item.runtimeId === selectedRuntimeId)
  if (!live) {
    return {
      ok: false,
      keepDraft: true,
      askAgain: true,
      diagnosis: {
        ok: false,
        kind: 'offline',
        computerName: 'Selected computer',
        message:
          'The selected computer is no longer available. Your draft is kept; choose a computer to send.',
        recovery: { kind: 'reconnect', label: 'Choose another computer' },
        keepDraft: true,
      },
    }
  }
  const startCheck = diagnoseComputerStartBlocker(live, {
    projectName: requirements.projectName,
    requireProject: requirements.requireProject,
    requiredProvider: requirements.requiredProvider,
  })
  if (!startCheck.ok) {
    return {
      ok: false,
      keepDraft: true,
      askAgain: true,
      diagnosis: startCheck,
    }
  }
  if (requirements.requireWriteAccess && live.hasWriteAccess === false) {
    return {
      ok: false,
      keepDraft: true,
      askAgain: true,
      diagnosis: {
        ok: false,
        kind: 'access-denied',
        computerName: live.name,
        message: `${live.name} does not grant write access for this task. Your draft is kept; choose another computer.`,
        keepDraft: true,
      },
    }
  }
  const requiredTools = (requirements.requiredTools ?? []).map((t) => t.toLowerCase())
  if (requiredTools.length > 0) {
    const missing = findMissingTool(live, requiredTools)
    if (missing) {
      return {
        ok: false,
        keepDraft: true,
        askAgain: true,
        diagnosis: {
          ok: false,
          kind: 'missing-tool',
          computerName: live.name,
          message: `${live.name} is missing required tool "${missing}". Your draft is kept; choose another computer.`,
          keepDraft: true,
        },
      }
    }
  }
  return { ok: true, candidate: live }
}
