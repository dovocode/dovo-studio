import type { RuntimeSnapshot } from '@dovo/protocol'
import type { InterfaceValues } from './interface-language'

export const fleetFeatures = [
  'knowledge-brain',
  'egress-proxy',
  'capability-leases',
  'decision-deck',
  'bug-capsule',
  'proof-ledger',
  'extensions-v2',
  'sovereign-apps',
  'mission-programs',
  'client-vaults',
  'frontier-workflows',
  'tactic-commons',
  'counterfactual-sovereignty',
  'protocol-compiler',
  'meshware',
  'proof-carrying-protocols',
  'sovereign-app-runner',
  'peer-sync',
  'captains',
  'captain-attach',
  'director-v2',
  'director-takeover',
] as const
export type FleetFeature = (typeof fleetFeatures)[number]

/** `connect` means the computer has not answered yet, so its version is still unknown. */
export type FleetFeatureAccess =
  | { available: true }
  | { available: false; reason: 'connect' | 'update'; message: string }

type UiText = (text: string, values?: InterfaceValues) => string

const available: FleetFeatureAccess = { available: true }
const update = (message: string): FleetFeatureAccess => ({
  available: false,
  reason: 'update',
  message,
})

/** Older computers omit these flags. Each one keeps its own message, so it can be translated. */
export function fleetFeatureAccess(
  snapshot: RuntimeSnapshot | null | undefined,
  feature: FleetFeature,
  uiText: UiText,
): FleetFeatureAccess {
  if (!snapshot)
    return {
      available: false,
      reason: 'connect',
      message: uiText('Connect to this computer to load this.'),
    }
  switch (feature) {
    case 'knowledge-brain':
      if (!snapshot.knowledgeBrainSupported)
        return update(uiText('Update this computer to use saved lessons and knowledge search.'))
      return available
    case 'egress-proxy':
      if (!snapshot.egressProxySupported)
        return update(uiText('Update this computer to use network rules.'))
      return available
    case 'capability-leases':
      if (!snapshot.capabilityLeasesSupported)
        return update(uiText('Update this computer to use timed permissions.'))
      return available
    case 'decision-deck':
      if (!snapshot.decisionDeckSupported)
        return update(uiText('Update this computer to use the full decision deck.'))
      return available
    case 'bug-capsule':
      if (!snapshot.bugCapsuleSupported)
        return update(uiText('Update this computer to use bug capsules.'))
      return available
    case 'proof-ledger':
      if (!snapshot.signedProofLedgerSupported)
        return update(uiText('Update this computer to use signed proofs.'))
      return available
    case 'extensions-v2':
      if (!snapshot.extensionsV2Supported)
        return update(uiText('Update this computer to use status, diff and decision extensions.'))
      return available
    case 'sovereign-apps':
      if (!snapshot.sovereignAppsSupported)
        return update(uiText('Update this computer to use local apps.'))
      return available
    case 'mission-programs':
      if (!snapshot.missionProgramsSupported)
        return update(uiText('Update this computer to use mission programs.'))
      return available
    case 'client-vaults':
      if (!snapshot.clientVaultsSupported)
        return update(uiText('Update this computer to use client vaults.'))
      return available
    case 'frontier-workflows':
      if (!snapshot.frontierWorkflowsSupported)
        return update(uiText('Update this computer to use advanced workflows.'))
      return available
    case 'tactic-commons':
      if (!snapshot.tacticCommonsSupported)
        return update(uiText('Update this computer to use tactic capsules and behavioral forks.'))
      return available
    case 'counterfactual-sovereignty':
      if (!snapshot.counterfactualSovereigntySupported)
        return update(uiText('Update this computer to use counterfactual witnesses and beliefs.'))
      return available
    case 'protocol-compiler':
      if (!snapshot.protocolCompilerSupported)
        return update(uiText('Update this computer to use the protocol compiler.'))
      return available
    case 'meshware':
      if (!snapshot.meshwareProtocolSupported)
        return update(uiText('Update this computer to use Meshware channels.'))
      return available
    case 'proof-carrying-protocols':
      if (!snapshot.proofCarryingProtocolsSupported)
        return update(uiText('Update this computer to use proof-carrying protocols.'))
      return available
    case 'sovereign-app-runner':
      if (!snapshot.sovereignAppRunnerSupported)
        return update(
          uiText(
            'Update this computer to use live local app previews and read-only SQLite queries.',
          ),
        )
      return available
    case 'peer-sync':
      if (!snapshot.peerSyncSupported)
        return update(
          uiText('Update this computer to use background peer sync and active protocol probing.'),
        )
      return available
    case 'captains':
      if (!snapshot.captainsSupported)
        return update(uiText('Update this computer to use Directors and crew coordination.'))
      return available
    case 'captain-attach':
      if (!snapshot.captainAttachSupported)
        return update(
          uiText('Update this computer to use Director watching and headless peer grants.'),
        )
      return available
    case 'director-v2':
      if (!snapshot.directorV2Supported)
        return update(
          uiText('Update this computer to use Director status, goals, and private notes.'),
        )
      return available
    case 'director-takeover':
      if (!snapshot.directorTakeoverSupported)
        return update(uiText('Update this computer to use Directors that run existing threads.'))
      return available
  }
}
