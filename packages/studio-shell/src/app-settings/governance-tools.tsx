import { Fragment } from 'react'
import type { RuntimeSnapshot } from '@dovo/protocol'
import { useStudioHost } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { useSelectedWorkspace } from '../workspace-selector'
import { KnowledgeSection } from './governance/knowledge'
import { LocalAppsSection } from './governance/local-apps'
import { NetworkSection } from './governance/network'
import { PeerSharingSection } from './governance/peer-sharing'
import { PermissionsSection } from './governance/permissions'
import { SettingsPage } from './layout'
import { jumpToGovernanceSection } from './settings-refinements'

export default function GovernanceToolsSettings() {
  const uiText = useInterfaceText()
  const { connected, runtimeId, snapshot } = useSelectedWorkspace((store) => ({
    connected: store.connected,
    runtimeId: store.activeRuntimeId,
    snapshot: store.snapshot,
  }))
  return (
    <SettingsPage
      title={uiText('Governance & local tools')}
      description={uiText(
        'Local apps, knowledge, network rules, peer sharing and permissions of this computer.',
      )}
    >
      {!connected && (
        <p role="status" className="text-xs text-muted-foreground">
          {uiText('Connect to this computer to load this.')}
        </p>
      )}
      {connected && snapshot && <GovernanceSummary snapshot={snapshot} />}
      {/* Answers, drafts and errors of one computer must not appear for another one. */}
      <Fragment key={runtimeId}>
        <LocalAppsSection />
        <KnowledgeSection />
        <NetworkSection />
        <PeerSharingSection />
        <PermissionsSection />
      </Fragment>
    </SettingsPage>
  )
}

/** Older computers leave a count out. Its fact is then absent, because zero would be a guess. */
function GovernanceSummary({
  snapshot: { pinnedSovereignApps, activeCapabilityLeaseCount, pendingDecisionCount },
}: {
  snapshot: Pick<
    RuntimeSnapshot,
    'pinnedSovereignApps' | 'activeCapabilityLeaseCount' | 'pendingDecisionCount'
  >
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const facts = [
    {
      label: uiText('Pinned local apps'),
      count: pinnedSovereignApps?.length,
      open: () => {
        jumpToGovernanceSection('governance-local-apps')
      },
    },
    {
      label: uiText('Active timed permissions'),
      count: activeCapabilityLeaseCount,
      open: () => {
        jumpToGovernanceSection('governance-permissions')
      },
    },
    {
      label: uiText('Pending decisions'),
      count: pendingDecisionCount,
      open:
        pendingDecisionCount && !host.settingsWindow
          ? () => host.navigate({ viewId: 'activity-inbox', entityId: 'needs-you' })
          : undefined,
    },
  ].filter(({ count }) => count !== undefined)
  if (!facts.length) return null
  return (
    <ul
      aria-label={uiText('This computer now')}
      className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground"
    >
      {facts.map(({ label, count, open }) => {
        const fact = (
          <>
            {label} <span className="font-medium tabular-nums text-foreground">{count}</span>
          </>
        )
        return (
          <li key={label}>
            {open ? (
              <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={open}>
                {fact}
              </Button>
            ) : (
              fact
            )}
          </li>
        )
      })}
    </ul>
  )
}
