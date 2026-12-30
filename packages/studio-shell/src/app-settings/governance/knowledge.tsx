import { useRef, useState } from 'react'
import { Schema } from 'effect'
import { mutableStruct } from '@dovo/protocol'
import { useWorkspaceSelector } from '@dovo/studio-core'
import {
  reindexKnowledgeByRepository,
  searchKnowledgeByRepository,
  type FleetClient,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import { Badge, Button, Input } from '@dovo/studio-ui'
import { SettingsSelect } from '../settings-select'
import {
  knowledgeScope,
  receiveKnowledge,
  shownKnowledge,
  type KnowledgeSearch,
} from './knowledge-search'
import { ToolError, ToolRead, ToolSection, useToolAction } from './section'

const embeddingSchema = mutableStruct({
  backend: Schema.String,
  modelPath: Schema.optional(Schema.String),
  dimension: Schema.Number,
  onnxAvailable: Schema.Boolean,
})
const readEmbedding = async ({ request }: FleetClient) => ({
  status: 'ready' as const,
  data: await request('/api/knowledge-brain/status', undefined, embeddingSchema, 'GET'),
})

export function KnowledgeSection() {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const runtimeId = useWorkspaceSelector((store) => store.activeRuntimeId)
  const embedding = useFleetRead('knowledge-brain', 'embedding', readEmbedding)
  const { busy, error, run } = useToolAction()
  const [picked, setPicked] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<KnowledgeSearch>()
  const [indexed, setIndexed] = useState<number>()
  const latestRequest = useRef(0)

  const projects = (client.snapshot?.workspace.repositories ?? []).filter(
    (project) => project.kind !== 'scratch' && !project.archived,
  )
  const project = projects.find(({ id }) => id === picked) ?? projects[0]
  const scope = knowledgeScope(project?.id ?? '', runtimeId)
  const shown = shownKnowledge(search, scope)
  const searching = !!shown && !shown.hits && !shown.error

  const pickProject = (id: string) => {
    setPicked(id)
    setSearch(undefined)
    setIndexed(undefined)
  }
  const findKnowledge = async (repositoryId: string) => {
    const request = { scope, requestId: ++latestRequest.current }
    setSearch(request)
    const answer = await searchKnowledgeByRepository(client, repositoryId, {
      query: query.trim(),
      limit: 8,
    }).then(
      (result) =>
        result.status === 'ready' ? { hits: result.data.hits } : { error: result.message },
      (cause: unknown) => ({ error: cause instanceof Error ? cause.message : String(cause) }),
    )
    setSearch((current) => receiveKnowledge(current, { ...request, ...answer }))
  }
  return (
    <ToolSection label={uiText('Knowledge Brain')}>
      <div className="grid gap-3 text-xs">
        <ToolRead read={embedding}>
          {({ backend, dimension }) => (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">{uiText('Embedding engine')}</span>
                <Badge variant="outline">
                  {backend} ({dimension}d)
                </Badge>
              </div>
              {project ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <SettingsSelect
                      label={uiText('Project')}
                      className="sm:w-56"
                      value={project.id}
                      options={projects.map(({ id, name }) => [id, name])}
                      onChange={pickProject}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || !client.connected}
                      onClick={() => {
                        setIndexed(undefined)
                        void run(
                          () => reindexKnowledgeByRepository(client, project.id),
                          (result) => {
                            setIndexed(result.indexed)
                            embedding.reload()
                          },
                        )
                      }}
                    >
                      {uiText('Reindex project')}
                    </Button>
                    {indexed !== undefined && (
                      <span role="status" className="text-muted-foreground">
                        {uiText('{count} records indexed', { count: indexed })}
                      </span>
                    )}
                  </div>
                  <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (client.connected && query.trim()) void findKnowledge(project.id)
                    }}
                  >
                    <Input
                      aria-label={uiText('Search Knowledge Brain')}
                      placeholder={uiText('Search local lessons, notes, and summaries…')}
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                    <Button
                      type="submit"
                      variant="outline"
                      size="sm"
                      disabled={searching || !client.connected || !query.trim()}
                    >
                      {uiText('Search')}
                    </Button>
                  </form>
                </>
              ) : (
                <p className="text-muted-foreground">
                  {uiText('Add a project to search its knowledge.')}
                </p>
              )}
            </>
          )}
        </ToolRead>
        <ToolError message={error || shown?.error || ''} />
      </div>
      {shown?.hits && <KnowledgeHits hits={shown.hits} />}
    </ToolSection>
  )
}

function KnowledgeHits({ hits }: { hits: NonNullable<KnowledgeSearch['hits']> }) {
  const uiText = useInterfaceText()
  if (!hits.length)
    return (
      <p role="status" className="px-4 py-3 text-xs text-muted-foreground">
        {uiText('No matching knowledge in this project.')}
      </p>
    )
  return (
    <ul className="divide-y divide-border-hairline text-xs">
      {hits.map((hit, index) => (
        <li key={`${hit.documentId}:${index}`} className="px-4 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 break-words font-medium">{hit.title}</span>
            <span className="shrink-0 font-mono text-micro text-muted-foreground">
              {hit.kind} · {hit.score.toFixed(2)}
            </span>
          </div>
          <p className="mt-0.5 line-clamp-2 text-muted-foreground">{hit.snippet}</p>
        </li>
      ))}
    </ul>
  )
}
