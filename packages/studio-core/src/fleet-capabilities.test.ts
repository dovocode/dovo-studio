import { describe, expect, it } from 'vite-plus/test'
import type { RuntimeSnapshot } from '@dovo/protocol'
import en from './interface-catalogs/en'
import pending from './interface-copy-pending.json'
import { fleetFeatureAccess, fleetFeatures, type FleetFeature } from './fleet-capabilities'

const uiText = (text: string) => text
const olderRuntime = {
  knowledgeBrainSupported: undefined,
  egressProxySupported: undefined,
  capabilityLeasesSupported: undefined,
  decisionDeckSupported: undefined,
  bugCapsuleSupported: undefined,
  signedProofLedgerSupported: undefined,
  extensionsV2Supported: undefined,
  sovereignAppsSupported: undefined,
  missionProgramsSupported: undefined,
  clientVaultsSupported: undefined,
  frontierWorkflowsSupported: undefined,
  tacticCommonsSupported: undefined,
  counterfactualSovereigntySupported: undefined,
  protocolCompilerSupported: undefined,
  meshwareProtocolSupported: undefined,
  proofCarryingProtocolsSupported: undefined,
  sovereignAppRunnerSupported: undefined,
  peerSyncSupported: undefined,
  captainsSupported: undefined,
  captainAttachSupported: undefined,
  directorV2Supported: undefined,
  directorTakeoverSupported: undefined,
} satisfies Partial<RuntimeSnapshot>

const flags = {
  'knowledge-brain': 'knowledgeBrainSupported',
  'egress-proxy': 'egressProxySupported',
  'capability-leases': 'capabilityLeasesSupported',
  'decision-deck': 'decisionDeckSupported',
  'bug-capsule': 'bugCapsuleSupported',
  'proof-ledger': 'signedProofLedgerSupported',
  'extensions-v2': 'extensionsV2Supported',
  'sovereign-apps': 'sovereignAppsSupported',
  'mission-programs': 'missionProgramsSupported',
  'client-vaults': 'clientVaultsSupported',
  'frontier-workflows': 'frontierWorkflowsSupported',
  'tactic-commons': 'tacticCommonsSupported',
  'counterfactual-sovereignty': 'counterfactualSovereigntySupported',
  'protocol-compiler': 'protocolCompilerSupported',
  meshware: 'meshwareProtocolSupported',
  'proof-carrying-protocols': 'proofCarryingProtocolsSupported',
  'sovereign-app-runner': 'sovereignAppRunnerSupported',
  'peer-sync': 'peerSyncSupported',
  captains: 'captainsSupported',
  'captain-attach': 'captainAttachSupported',
  'director-v2': 'directorV2Supported',
  'director-takeover': 'directorTakeoverSupported',
} satisfies Record<FleetFeature, keyof typeof olderRuntime>

const snapshot = (fields: Partial<RuntimeSnapshot>) => fields as RuntimeSnapshot

describe('fleet feature access', () => {
  it.each(fleetFeatures)('asks for an update when an older runtime omits %s', (feature) => {
    const access = fleetFeatureAccess(snapshot(olderRuntime), feature, uiText)
    expect(access).toMatchObject({ available: false, reason: 'update' })
    if (access.available) throw new Error('Expected a fallback')
    expect(access.message).toMatch(/^Update this computer to use /)
    expect(Object.hasOwn(en, access.message) || pending.includes(access.message)).toBe(true)
  })

  it.each(fleetFeatures)('opens %s with its own flag and no other', (feature) => {
    const only = snapshot({ ...olderRuntime, [flags[feature]]: true })
    expect(fleetFeatures.filter((id) => fleetFeatureAccess(only, id, uiText).available)).toEqual([
      feature,
    ])
  })

  it('does not ask for an update before the computer has answered', () => {
    expect(fleetFeatureAccess(null, 'decision-deck', uiText)).toMatchObject({ reason: 'connect' })
  })
})
