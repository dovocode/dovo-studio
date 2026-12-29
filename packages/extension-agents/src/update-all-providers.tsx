import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  acpInstallationSchema,
  type AcpInstallation,
  type AcpRegistryResponse,
} from '@dovo/protocol'
import { Badge, Button } from '@dovo/studio-ui'
import { useState } from 'react'
import {
  outdatedProviders,
  shownUpdates,
  updateProviders,
  type ProviderUpdate,
  type ProviderUpdateState,
} from './provider-updates'
import { useSelectedWorkspace } from './workspace-selector'

const stateLabels: Record<ProviderUpdateState['status'], string> = {
  waiting: 'Waiting',
  updating: 'Updating…',
  updated: 'Updated',
  failed: 'Failed',
}

export function UpdateAllProviders({
  registry,
  installations,
  disabled,
  onFinished,
}: {
  registry: AcpRegistryResponse | null
  installations: readonly AcpInstallation[]
  disabled: boolean
  onFinished: () => void
}) {
  const uiText = useInterfaceText()
  const request = useSelectedWorkspace((store) => store.request)
  const [run, setRun] = useState<{ updates: readonly ProviderUpdate[]; busy: boolean }>()
  const [states, setStates] = useState<Record<string, ProviderUpdateState>>({})
  const outdated = outdatedProviders(registry, installations)
  const shown = shownUpdates(outdated, run)
  if (!shown.length) return null
  const start = async () => {
    setRun({ updates: outdated, busy: true })
    await updateProviders(
      outdated,
      (registryId) =>
        request('/api/agents/acp/install', { registryId }, acpInstallationSchema, 'POST'),
      (id, state) => setStates((current) => ({ ...current, [id]: state })),
    )
    setRun({ updates: outdated, busy: false })
    onFinished()
  }
  return (
    <div className="grid gap-2 border-t border-border/50 pt-3">
      <Button
        type="button"
        size="sm"
        className="justify-self-start"
        disabled={disabled || run?.busy || !outdated.length}
        onClick={() => void start()}
      >
        {run?.busy
          ? uiText('Updating…')
          : outdated.length
            ? uiText('Update all outdated ({value0})', { value0: outdated.length })
            : uiText('Up to date')}
      </Button>
      <ul className="grid gap-1.5" aria-live="polite">
        {shown.map((update) => {
          const state = states[update.id]
          return (
            <li key={update.id} className="grid gap-0.5 text-xs">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{update.name}</span>
                <span className="text-muted-foreground tabular-nums">
                  {update.from} → {update.to}
                </span>
                {state && (
                  <Badge variant={state.status === 'failed' ? 'destructive' : 'secondary'}>
                    {uiText(stateLabels[state.status])}
                  </Badge>
                )}
              </span>
              {state?.status === 'failed' && (
                <span role="alert" className="text-destructive">
                  {state.error}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
