import { useId, useState } from 'react'
import { Copy } from 'lucide-react'
import type { ClientVault, KnowledgeSearchHit } from '@dovo/protocol'
import { fleetFeatureAccess } from '@dovo/studio-core/fleet-capabilities'
import {
  listClientVaults,
  reindexKnowledgeByRepository,
  searchKnowledgeByRepository,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import { Badge, Button, Disclosure, IconButton, Input } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { ReadStatus } from '../review/tools/read-status'
import { useFleetAction } from '../review/tools/use-fleet-action'
import { useSelectedWorkspace } from '../workspace-selector'

/** Reads nothing until it opens, so the thread panel stays as fast as before. */
export function ProjectMemoryCard({ repositoryId }: { repositoryId: string }) {
  const uiText = useInterfaceText()
  const { snapshot } = useSelectedWorkspace((store) => ({ snapshot: store.snapshot }))
  const [open, setOpen] = useState(false)
  const memory = fleetFeatureAccess(snapshot, 'knowledge-brain', uiText).available
  const vaults = fleetFeatureAccess(snapshot, 'client-vaults', uiText).available
  if (!memory && !vaults) return null
  return (
    <Disclosure
      className="mt-2"
      title={uiText('Project memory & vault')}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      {open && (
        <div className="grid gap-3 pb-1 pt-1 text-xs">
          {vaults && <ProjectVault repositoryId={repositoryId} />}
          {memory && <ProjectMemory repositoryId={repositoryId} />}
        </div>
      )}
    </Disclosure>
  )
}

function ProjectVault({ repositoryId }: { repositoryId: string }) {
  const vaults = useFleetRead('client-vaults', 'all', listClientVaults)
  return (
    <ReadStatus state={vaults}>
      {(data) => (
        <ProjectVaultSummary
          vault={data.vaults.find((entry) => entry.repositoryIds.includes(repositoryId))}
        />
      )}
    </ReadStatus>
  )
}

export function ProjectVaultSummary({ vault }: { vault: ClientVault | undefined }) {
  const uiText = useInterfaceText()
  if (!vault)
    return (
      <p className="text-muted-foreground">{uiText('This project is not in a client vault.')}</p>
    )
  return (
    <div className="grid gap-1">
      <p className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-words font-medium">{vault.name}</span>
        <Badge variant={vault.strictIsolation ? 'success' : 'outline'}>
          {vault.strictIsolation ? uiText('Isolated') : uiText('Shared')}
        </Badge>
      </p>
      {vault.isolationRoot && (
        <p className="break-all font-mono text-micro text-muted-foreground">
          {vault.isolationRoot}
        </p>
      )}
    </div>
  )
}

function ProjectMemory({ repositoryId }: { repositoryId: string }) {
  const uiText = useInterfaceText()
  const id = useId()
  const client = useFleetClient()
  const { busy, error, run } = useFleetAction()
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<KnowledgeSearchHit[]>()
  const [notice, setNotice] = useState('')
  const disabled = busy || !client.connected
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (disabled || !query.trim()) return
        setNotice('')
        void run(
          () =>
            searchKnowledgeByRepository(client, repositoryId, { query: query.trim(), limit: 6 }),
          (data) => setHits(data.hits),
        )
      }}
    >
      <label htmlFor={id} className="font-medium">
        {uiText('Search project memory')}
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="search"
          className="h-8 min-w-0 flex-1 text-xs"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" disabled={disabled || !query.trim()}>
          {uiText('Search')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      {hits && <KnowledgeHits hits={hits} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={() => {
            setNotice('')
            void run(
              () => reindexKnowledgeByRepository(client, repositoryId),
              ({ indexed }) => setNotice(uiText('Indexed {count} records.', { count: indexed })),
            )
          }}
        >
          {uiText('Reindex')}
        </Button>
        {notice && (
          <span role="status" className="text-muted-foreground">
            {notice}
          </span>
        )}
      </div>
    </form>
  )
}

export function KnowledgeHits({ hits }: { hits: readonly KnowledgeSearchHit[] }) {
  const uiText = useInterfaceText()
  if (!hits.length)
    return (
      <p role="status" className="text-muted-foreground">
        {uiText('No matching records.')}
      </p>
    )
  return (
    <ul className="grid gap-2">
      {hits.map((hit) => (
        <li key={hit.documentId} className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            <p className="break-words font-medium">
              {hit.title}
              {hit.stale && (
                <span className="font-normal text-muted-foreground">
                  {' '}
                  · {uiText('Out of date')}
                </span>
              )}
            </p>
            <p className="line-clamp-3 break-words text-muted-foreground">{hit.snippet}</p>
          </div>
          <IconButton
            type="button"
            label={uiText('Copy {title}', { title: hit.title })}
            onClick={() => void copyTextToClipboard(hit.snippet)}
          >
            <Copy size={13} />
          </IconButton>
        </li>
      ))}
    </ul>
  )
}
